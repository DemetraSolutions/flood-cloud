import { AppError } from '../../shared/http/errors.ts';
import type { XmlElement } from '../../shared/safe-xml/safe-xml.ts';
import { HIDDEN_CHARACTERS } from '../../shared/validation/schema.ts';
import { ELECTRONIC_TYPES } from './documents.schemas.ts';
import { MAX_DOCUMENT_LINES, MAX_DOCUMENT_YEAR, MIN_DOCUMENT_YEAR } from './documents.limits.ts';

/**
 * What a passive invoice (an electronic invoice a supplier issued to a company of the group, `doc/Tasks.md` step DOC6) is read as: the data of the FatturaPA the platform keeps and shows, taken from the tree of the XML ({@link parseXml}) and **checked structurally**. It does not
 * recalculate or correct anything: the figures are the supplier's, and what looks wrong in them (a total that does not add up, a currency that is not the euro) is a warning that goes with the invoice, never a reason to change it.
 *
 * Only what the registration needs is read: the supplier and the customer, the document, the lines, the summary of the tax, the payments and the discount on the whole. A file with more than one invoice (a batch) is refused. Every text is cleaned of control and invisible characters and
 * clipped; every number is checked and has a bounded size; a problem that makes the file unusable is a `422` with the field of the file, one that does not is a warning.
 *
 * @module
 */

/** The identity of a party as the FatturaPA gives it: the VAT number with its country, and the tax code. At least one is present. */
export interface PassiveId {
  /** The country of the VAT number (two letters, upper case), `null` without a VAT number. */
  readonly country: string | null;
  /** The VAT number without the country, upper case. */
  readonly vatNumber: string | null;
  readonly taxCode: string | null;
}

/** The VAT number of a party with its country (`IT01234567890`), as the contacts and the companies store it; `null` when the party has none. */
export const vatNumberOf = (id: PassiveId): string | null => (id.country === null || id.vatNumber === null ? null : `${id.country}${id.vatNumber}`);

/** A party of the invoice: the supplier (`CedentePrestatore`) or the customer (`CessionarioCommittente`). */
export interface PassiveParty {
  readonly id: PassiveId;
  /** The name to show: the company name, else the first name and the surname. */
  readonly name: string | null;
  readonly companyName: string | null;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly address: { readonly street: string | null; readonly postcode: string | null; readonly city: string | null; readonly province: string | null; readonly country: string | null };
  readonly email: string | null;
  readonly phone: string | null;
}

/** An article code of a line: its type (`EAN`, `INTERNO`…) and its value. */
export interface PassiveCode {
  readonly type: string | null;
  readonly value: string;
}

/** A line of the invoice. */
export interface PassiveLine {
  /** The position in the list, from 0: what a match refers to. */
  readonly index: number;
  /** The number the supplier gave the line (`NumeroLinea`). */
  readonly number: number | null;
  readonly description: string;
  readonly quantity: number;
  readonly unit: string | null;
  readonly unitPrice: number;
  /** The total of the line without tax, discounts applied (`PrezzoTotale`). */
  readonly netTotal: number;
  readonly taxRate: number;
  readonly taxNature: string | null;
  readonly codes: readonly PassiveCode[];
}

/** A row of the summary of the tax. */
export interface PassiveSummary {
  readonly taxRate: number;
  readonly taxNature: string | null;
  readonly taxable: number;
  readonly tax: number;
  /** `I` immediate, `D` deferred, `S` split payment. */
  readonly exigibility: string | null;
  readonly reference: string | null;
}

/** A payment of the invoice. */
export interface PassivePayment {
  readonly method: string | null;
  readonly dueDate: string | null;
  readonly amount: number | null;
  readonly iban: string | null;
  readonly beneficiary: string | null;
}

/** The discount or the surcharge on the whole document. */
export interface PassiveAdjustment {
  readonly type: 'discount' | 'surcharge';
  readonly percentage: number;
  readonly amount: number;
}

/** What is wrong with the file without making it unusable. */
export interface PassiveIssue {
  /** Where, in the names of the FatturaPA (`FatturaElettronicaBody.DatiGenerali.DatiGeneraliDocumento.Numero`) or of the lines (`lines.2.netTotal`). */
  readonly field: string;
  readonly code: string;
  readonly severity: 'error' | 'warning';
  /** A short sentence in Italian. */
  readonly message: string;
}

/** The invoice read from the file. */
export interface ParsedPassiveInvoice {
  /** `FPR12` or `FPA12`, as the file says. */
  readonly format: string | null;
  readonly supplier: PassiveParty;
  readonly customer: PassiveParty;
  /** `TD01`… */
  readonly documentType: string;
  readonly currency: string;
  /** The date of the invoice, `YYYY-MM-DD`. */
  readonly date: string;
  /** The number the supplier gave it. */
  readonly number: string;
  readonly causes: readonly string[];
  readonly lines: readonly PassiveLine[];
  readonly summary: readonly PassiveSummary[];
  readonly payments: { readonly conditions: string | null; readonly details: readonly PassivePayment[] };
  readonly adjustment: PassiveAdjustment | null;
  readonly totals: { readonly taxable: number; readonly tax: number; readonly total: number };
  readonly issues: readonly PassiveIssue[];
}

/** Most issues a file reports. */
const MAX_ISSUES = 50;

/** The tolerance of the checks of the figures, in euro: the supplier rounds each line and each summary row. */
const TOLERANCE = 0.05;

/** Longest text kept for a description, a name and the other fields. */
const LIMITS = Object.freeze({ description: 1000, name: 200, short: 60, code: 100, causes: 6 });

/** Every control and invisible character, wherever it is. */
const HIDDEN_ALL = new RegExp(HIDDEN_CHARACTERS.source, 'g');

/** Whether a text is a date written `YYYY-MM-DD` that exists. */
function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return false;
  }
  const date = new Date(`${text}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

const refuse = (field: string, issue: string): AppError => new AppError('VALIDATION_ERROR', { details: [{ field: `file.${field}`, issue }] });

/** The first child with a name, `undefined` when there is none. */
const child = (node: XmlElement | undefined, name: string): XmlElement | undefined => node?.children.find((candidate) => candidate.name === name);

/** The children with a name. */
const kids = (node: XmlElement | undefined, name: string): XmlElement[] => (node === undefined ? [] : node.children.filter((candidate) => candidate.name === name));

/** A text cleaned of the line breaks, the control characters and the invisible ones, trimmed and clipped to `max`; `null` when nothing is left. */
function clean(raw: string, max: number): string | null {
  const plain = raw.replace(/[\t\r\n]+/g, ' ').replace(HIDDEN_ALL, '').trim();
  return plain === '' ? null : plain.slice(0, max);
}

/** The text of the element at a path, cleaned and clipped to `max`; `null` when it is missing or empty. */
function text(node: XmlElement | undefined, path: readonly string[], max: number): string | null {
  let current = node;
  for (const name of path) {
    current = child(current, name);
  }
  return current === undefined ? null : clean(current.text, max);
}

/** A decimal number written in the plain form of the FatturaPA (`12`, `-0.5`, `1234.12345678`), `null` when it is missing and `NaN` is never returned: a malformed value is refused. */
function decimal(node: XmlElement | undefined, path: readonly string[], field: string): number | null {
  const raw = text(node, path, 40);
  if (raw === null) {
    return null;
  }
  if (!/^-?\d{1,15}(\.\d{1,8})?$/.test(raw)) {
    throw refuse(field, 'format');
  }
  return Number(raw);
}

const required = (value: number | null, field: string): number => {
  if (value === null) {
    throw refuse(field, 'required');
  }
  return value;
};

/** A value rounded to two decimals. */
const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100 + 0;

/** The identity of a party. */
function idOf(data: XmlElement | undefined, field: string): PassiveId {
  const country = text(data, ['IdFiscaleIVA', 'IdPaese'], 2)?.toUpperCase() ?? null;
  const vat = text(data, ['IdFiscaleIVA', 'IdCodice'], 40)?.toUpperCase() ?? null;
  const taxCode = text(data, ['CodiceFiscale'], 40)?.toUpperCase() ?? null;
  if ((country === null) !== (vat === null) || (country !== null && !/^[A-Z]{2}$/.test(country)) || (vat !== null && !/^[A-Z0-9]{1,28}$/.test(vat))) {
    throw refuse(`${field}.vatNumber`, 'format');
  }
  if (taxCode !== null && !/^[A-Z0-9]{11,16}$/.test(taxCode)) {
    throw refuse(`${field}.taxCode`, 'format');
  }
  if (vat === null && taxCode === null) {
    throw refuse(field, 'required');
  }
  return { country, vatNumber: vat, taxCode };
}

/** A party of the invoice. */
function partyOf(party: XmlElement | undefined, field: string): PassiveParty {
  const data = child(party, 'DatiAnagrafici');
  const name = child(data, 'Anagrafica');
  const companyName = text(name, ['Denominazione'], LIMITS.name);
  const firstName = text(name, ['Nome'], 100);
  const lastName = text(name, ['Cognome'], 100);
  const shown = companyName ?? ([firstName, lastName].filter((part) => part !== null).join(' ') || null);
  if (shown === null) {
    throw refuse(`${field}.name`, 'required');
  }
  const seat = child(party, 'Sede');
  const street = [text(seat, ['Indirizzo'], 150), text(seat, ['NumeroCivico'], 20)].filter((part) => part !== null).join(' ');
  return {
    id: idOf(data, field),
    name: shown,
    companyName,
    firstName,
    lastName,
    address: { street: street === '' ? null : street, postcode: text(seat, ['CAP'], 20), city: text(seat, ['Comune'], 100), province: text(seat, ['Provincia'], 10)?.toUpperCase() ?? null, country: text(seat, ['Nazione'], 2)?.toUpperCase() ?? null },
    email: text(party, ['Contatti', 'Email'], 254),
    phone: text(party, ['Contatti', 'Telefono'], 64),
  };
}

/** The discount or the surcharge on the whole document (the first one the file has; `null` for none). */
function adjustmentOf(general: XmlElement | undefined): PassiveAdjustment | null {
  const found = kids(general, 'ScontoMaggiorazione')[0];
  const kind = text(found, ['Tipo'], 2);
  if (found === undefined || (kind !== 'SC' && kind !== 'MG')) {
    return null;
  }
  return { type: kind === 'SC' ? 'discount' : 'surcharge', percentage: decimal(found, ['Percentuale'], 'FatturaElettronicaBody.DatiGenerali.DatiGeneraliDocumento.ScontoMaggiorazione.Percentuale') ?? 0, amount: decimal(found, ['Importo'], 'FatturaElettronicaBody.DatiGenerali.DatiGeneraliDocumento.ScontoMaggiorazione.Importo') ?? 0 };
}

/** The article codes of a line, at most five (the schema allows no more). */
function codesOf(line: XmlElement): PassiveCode[] {
  return kids(line, 'CodiceArticolo')
    .slice(0, 5)
    .flatMap((code) => {
      const value = text(code, ['CodiceValore'], LIMITS.code);
      return value === null ? [] : [{ type: text(code, ['CodiceTipo'], 35)?.toUpperCase() ?? null, value }];
    });
}

/** The lines of the invoice. */
function linesOf(detail: XmlElement | undefined): PassiveLine[] {
  const rows = kids(detail, 'DettaglioLinee');
  if (rows.length === 0) {
    throw refuse('lines', 'required');
  }
  if (rows.length > MAX_DOCUMENT_LINES) {
    throw refuse('lines', 'tooMany');
  }
  return rows.map((row, index) => {
    const where = `lines.${String(index)}`;
    const number = decimal(row, ['NumeroLinea'], `${where}.number`);
    const description = text(row, ['Descrizione'], LIMITS.description);
    if (description === null) {
      throw refuse(`${where}.description`, 'required');
    }
    const quantity = decimal(row, ['Quantita'], `${where}.quantity`) ?? 1;
    const unitPrice = required(decimal(row, ['PrezzoUnitario'], `${where}.unitPrice`), `${where}.unitPrice`);
    const netTotal = required(decimal(row, ['PrezzoTotale'], `${where}.netTotal`), `${where}.netTotal`);
    const taxRate = required(decimal(row, ['AliquotaIVA'], `${where}.taxRate`), `${where}.taxRate`);
    return { index, number: number === null ? null : Math.trunc(number), description, quantity, unit: text(row, ['UnitaMisura'], 10), unitPrice, netTotal, taxRate, taxNature: text(row, ['Natura'], 5)?.toUpperCase() ?? null, codes: codesOf(row) };
  });
}

/** The rows of the summary of the tax: one for each rate and nature, so never more than the lines (more is `tooMany`, as the lines: the rows are kept in the document and shown). */
function summaryOf(detail: XmlElement | undefined): PassiveSummary[] {
  const rows = kids(detail, 'DatiRiepilogo');
  if (rows.length > MAX_DOCUMENT_LINES) {
    throw refuse('summary', 'tooMany');
  }
  return rows.map((row, index) => {
    const where = `summary.${String(index)}`;
    return {
      taxRate: required(decimal(row, ['AliquotaIVA'], `${where}.taxRate`), `${where}.taxRate`),
      taxNature: text(row, ['Natura'], 5)?.toUpperCase() ?? null,
      taxable: required(decimal(row, ['ImponibileImporto'], `${where}.taxable`), `${where}.taxable`),
      tax: required(decimal(row, ['Imposta'], `${where}.tax`), `${where}.tax`),
      exigibility: text(row, ['EsigibilitaIVA'], 1)?.toUpperCase() ?? null,
      reference: text(row, ['RiferimentoNormativo'], 100),
    };
  });
}

/** The payments of the invoice (a file may repeat the block of the payments). */
function paymentsOf(body: XmlElement | undefined): ParsedPassiveInvoice['payments'] {
  const blocks = kids(body, 'DatiPagamento');
  const details = blocks.flatMap((block, blockIndex) =>
    kids(block, 'DettaglioPagamento').map((detail, index): PassivePayment => {
      const where = `payments.${String(blockIndex)}.${String(index)}`;
      const due = text(detail, ['DataScadenzaPagamento'], 10);
      return {
        method: text(detail, ['ModalitaPagamento'], 4)?.toUpperCase() ?? null,
        dueDate: due !== null && isDate(due) ? due : null,
        amount: decimal(detail, ['ImportoPagamento'], `${where}.amount`),
        iban: text(detail, ['IBAN'], 34)?.replace(/\s+/g, '').toUpperCase() ?? null,
        beneficiary: text(detail, ['Beneficiario'], LIMITS.name),
      };
    }),
  );
  return { conditions: text(blocks[0], ['CondizioniPagamento'], 4)?.toUpperCase() ?? null, details: details.slice(0, 50) };
}

/** The warnings: what the figures of the file say about themselves. */
function checksOf(invoice: Omit<ParsedPassiveInvoice, 'issues'>, extra: { readonly rounding: number; readonly spare: boolean }, known: boolean): PassiveIssue[] {
  const issues: PassiveIssue[] = [];
  const warn = (field: string, code: string, message: string): void => {
    issues.push({ field, code, severity: 'warning', message });
  };
  const body = 'FatturaElettronicaBody';
  if (invoice.format !== 'FPR12' && invoice.format !== 'FPA12') {
    warn('FatturaElettronica.versione', 'formatVersion', 'Formato di trasmissione non riconosciuto');
  }
  if (!known) {
    warn(`${body}.DatiGenerali.DatiGeneraliDocumento.TipoDocumento`, 'documentType', 'Tipo documento non previsto dal formato');
  }
  if (invoice.currency !== 'EUR') {
    warn(`${body}.DatiGenerali.DatiGeneraliDocumento.Divisa`, 'currency', 'La divisa non è l’euro: gli importi sono registrati come indicati');
  }
  if (invoice.number.length > 20) {
    warn(`${body}.DatiGenerali.DatiGeneraliDocumento.Numero`, 'numberLength', 'Il numero supera i 20 caratteri del formato');
  }
  const adjusted = invoice.adjustment !== null || extra.spare;
  if (invoice.summary.length === 0) {
    warn(`${body}.DatiBeniServizi.DatiRiepilogo`, 'summaryMissing', 'Riepilogo IVA assente: i totali sono ricavati dalle righe');
  } else if (!adjusted) {
    for (const [index, row] of invoice.summary.entries()) {
      const lines = invoice.lines.filter((line) => line.taxRate === row.taxRate && line.taxNature === row.taxNature);
      const sum = lines.reduce((total, line) => total + line.netTotal, 0);
      if (Math.abs(sum - row.taxable) > TOLERANCE) {
        warn(`summary.${String(index)}.taxable`, 'summaryTaxable', 'L’imponibile del riepilogo non corrisponde alla somma delle righe');
      }
      if (row.taxNature === null && Math.abs((row.taxable * row.taxRate) / 100 - row.tax) > TOLERANCE) {
        warn(`summary.${String(index)}.tax`, 'summaryTax', 'L’imposta del riepilogo non corrisponde all’aliquota');
      }
    }
  }
  const split = invoice.summary.some((row) => row.exigibility === 'S');
  const computed = round2(invoice.totals.taxable + invoice.totals.tax + extra.rounding);
  if (!split && Math.abs(computed - invoice.totals.total) > TOLERANCE) {
    warn(`${body}.DatiGenerali.DatiGeneraliDocumento.ImportoTotaleDocumento`, 'total', 'L’importo totale non corrisponde a imponibile più imposta');
  }
  const paid = invoice.payments.details.reduce((total, detail) => total + (detail.amount ?? 0), 0);
  if (!split && invoice.payments.details.length > 0 && Math.abs(paid - invoice.totals.total) > TOLERANCE) {
    warn(`${body}.DatiPagamento`, 'payments', 'I pagamenti non corrispondono all’importo totale');
  }
  return issues.slice(0, MAX_ISSUES);
}

/**
 * Reads an electronic invoice from the tree of its XML.
 *
 * @param root The root element of the file.
 * @returns The invoice, with the warnings the checks of its figures found.
 * @throws {AppError} `VALIDATION_ERROR` (`422`) with the field of the file (`file.<field>`): `root` `notInvoice` for a document that is not a FatturaPA, `body` `multipleInvoices` for a batch, a party without an identity or a name, a date, a type, a number or a number of lines that is missing or not valid, more rows of the summary of the tax than the lines a document may have (`summary` `tooMany`), a figure that is not a number.
 */
export function parsePassiveInvoice(root: XmlElement): ParsedPassiveInvoice {
  if (root.name !== 'FatturaElettronica') {
    throw refuse('root', 'notInvoice');
  }
  const bodies = kids(root, 'FatturaElettronicaBody');
  if (bodies.length === 0) {
    throw refuse('body', 'notInvoice');
  }
  if (bodies.length > 1) {
    throw refuse('body', 'multipleInvoices');
  }
  const header = child(root, 'FatturaElettronicaHeader');
  const body = bodies[0]!;
  const general = child(child(body, 'DatiGenerali'), 'DatiGeneraliDocumento');
  const detail = child(body, 'DatiBeniServizi');
  const documentType = text(general, ['TipoDocumento'], 4)?.toUpperCase() ?? null;
  if (documentType === null || !/^TD\d{2}$/.test(documentType)) {
    throw refuse('documentType', documentType === null ? 'required' : 'format');
  }
  const date = text(general, ['Data'], 10);
  if (date === null || !isDate(date) || Number(date.slice(0, 4)) < MIN_DOCUMENT_YEAR || Number(date.slice(0, 4)) > MAX_DOCUMENT_YEAR) {
    throw refuse('date', date === null ? 'required' : 'format');
  }
  const number = text(general, ['Numero'], 64);
  if (number === null) {
    throw refuse('number', 'required');
  }
  const lines = linesOf(detail);
  const summary = summaryOf(detail);
  const rounding = decimal(general, ['Arrotondamento'], 'FatturaElettronicaBody.DatiGenerali.DatiGeneraliDocumento.Arrotondamento') ?? 0;
  const spare = kids(detail, 'DatiRiepilogo').some((row) => (decimal(row, ['SpeseAccessorie'], 'summary.spare') ?? 0) !== 0);
  const taxable = round2(summary.length === 0 ? lines.reduce((total, line) => total + line.netTotal, 0) : summary.reduce((total, row) => total + row.taxable, 0));
  const tax = round2(summary.length === 0 ? lines.reduce((total, line) => total + (line.netTotal * line.taxRate) / 100, 0) : summary.reduce((total, row) => total + row.tax, 0));
  const stated = decimal(general, ['ImportoTotaleDocumento'], 'FatturaElettronicaBody.DatiGenerali.DatiGeneraliDocumento.ImportoTotaleDocumento');
  const partial: Omit<ParsedPassiveInvoice, 'issues'> = {
    format: root.attributes.get('versione')?.slice(0, 10) ?? null,
    supplier: partyOf(child(header, 'CedentePrestatore'), 'supplier'),
    customer: partyOf(child(header, 'CessionarioCommittente'), 'customer'),
    documentType,
    currency: text(general, ['Divisa'], 3)?.toUpperCase() ?? 'EUR',
    date,
    number,
    causes: kids(general, 'Causale')
      .slice(0, LIMITS.causes)
      .flatMap((cause) => clean(cause.text, 200) ?? []),
    lines,
    summary,
    payments: paymentsOf(body),
    adjustment: adjustmentOf(general),
    totals: { taxable, tax, total: stated ?? round2(taxable + tax + rounding) },
  };
  return { ...partial, issues: checksOf(partial, { rounding, spare }, (ELECTRONIC_TYPES as readonly string[]).includes(documentType)) };
}
