/**
 * Builder of electronic invoices received from a supplier (FatturaPA), written by hand for the tests of the passive invoices: the structure the parser reads, with every part optional so a test can leave out or break what it checks. Every value is invented.
 */

/** A party of the file. */
export interface PartyOptions {
  readonly country?: string | null;
  readonly vat?: string | null;
  readonly taxCode?: string | null;
  readonly name?: string | null;
  readonly firstName?: string | undefined;
  readonly lastName?: string | undefined;
  readonly address?: string;
  readonly postcode?: string;
  readonly city?: string;
  readonly province?: string | undefined;
  readonly nation?: string | null;
  readonly email?: string | undefined;
  readonly phone?: string | undefined;
}

/** A line of the file. */
export interface LineOptions {
  readonly number?: number | null;
  readonly description?: string;
  readonly quantity?: string | null;
  readonly unit?: string;
  readonly unitPrice?: string;
  readonly total?: string;
  readonly rate?: string;
  readonly nature?: string;
  readonly codes?: ReadonlyArray<{ readonly type?: string; readonly value?: string }>;
}

/** What the file says. */
export interface InvoiceOptions {
  readonly supplier?: PartyOptions;
  readonly customer?: PartyOptions;
  readonly format?: string | null;
  readonly type?: string | null;
  readonly currency?: string | null;
  readonly date?: string | null;
  readonly number?: string | null;
  readonly causes?: readonly string[];
  readonly lines?: readonly LineOptions[];
  /** `null` leaves the summary out; `'auto'` computes it from the lines. */
  readonly summary?: 'auto' | null | ReadonlyArray<{ readonly rate: string; readonly nature?: string; readonly taxable: string; readonly tax: string; readonly exigibility?: string; readonly reference?: string }>;
  readonly total?: string | null;
  readonly payments?: ReadonlyArray<{ readonly method?: string; readonly due?: string; readonly amount?: string; readonly iban?: string; readonly beneficiary?: string }> | null;
  readonly adjustment?: { readonly type: string; readonly percentage?: string; readonly amount?: string };
  readonly bodies?: number;
  readonly root?: string;
  readonly declaration?: string;
}

/** The customer the tests address the invoices to (the VAT number of the company of the world). */
export const CUSTOMER: PartyOptions = { country: 'IT', vat: '00743110157', taxCode: '00743110157', name: 'Bar Esempio S.r.l.', address: 'Via Roma', postcode: '20100', city: 'Milano', province: 'MI', nation: 'IT' };

/** The supplier of the tests. */
export const SUPPLIER: PartyOptions = { country: 'IT', vat: '04567890123', taxCode: '04567890123', name: 'Fornitore Uno S.p.A.', address: 'Via Dante 7', postcode: '40100', city: 'Bologna', province: 'BO', nation: 'IT', email: 'info@fornitore.example', phone: '0510000000' };

/** The text with the five characters XML needs written out. */
export const esc = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const tag = (name: string, value: string | number | null | undefined): string => (value === null || value === undefined ? '' : `<${name}>${esc(String(value))}</${name}>`);

function party(options: PartyOptions, kind: 'CedentePrestatore' | 'CessionarioCommittente'): string {
  const id = options.vat === null || options.vat === undefined ? '' : `<IdFiscaleIVA>${tag('IdPaese', options.country ?? 'IT')}${tag('IdCodice', options.vat)}</IdFiscaleIVA>`;
  const person = options.name === null || options.name === undefined ? `${tag('Nome', options.firstName)}${tag('Cognome', options.lastName)}` : tag('Denominazione', options.name);
  const seat = `<Sede>${tag('Indirizzo', options.address ?? 'Via Prova 1')}${tag('CAP', options.postcode ?? '00100')}${tag('Comune', options.city ?? 'Roma')}${tag('Provincia', options.province)}${tag('Nazione', options.nation === undefined ? 'IT' : options.nation)}</Sede>`;
  const contacts = options.email === undefined && options.phone === undefined ? '' : `<Contatti>${tag('Telefono', options.phone)}${tag('Email', options.email)}</Contatti>`;
  return `<${kind}><DatiAnagrafici>${id}${tag('CodiceFiscale', options.taxCode)}<Anagrafica>${person}</Anagrafica>${kind === 'CedentePrestatore' ? '<RegimeFiscale>RF01</RegimeFiscale>' : ''}</DatiAnagrafici>${seat}${contacts}</${kind}>`;
}

/** The default lines: a product with a supplier code and a barcode, and a free one. */
export const LINES: readonly LineOptions[] = [
  { description: 'Birra chiara 33cl', quantity: '10.00', unit: 'PZ', unitPrice: '1.20000000', total: '12.00', rate: '22.00', codes: [{ type: 'INTERNO', value: 'BIR33' }, { type: 'EAN', value: '8000000000017' }] },
  { description: 'Trasporto', quantity: '1.00', unitPrice: '5.00000000', total: '5.00', rate: '22.00' },
];

const money = (value: number): string => value.toFixed(2);

/** The invoice as the text of the XML. */
export function invoiceXml(options: InvoiceOptions = {}): string {
  const lines = options.lines ?? LINES;
  const body = (): string => {
    const rows = lines
      .map(
        (line, index) =>
          `<DettaglioLinee>${tag('NumeroLinea', line.number === undefined ? index + 1 : line.number)}${(line.codes ?? []).map((code) => `<CodiceArticolo>${tag('CodiceTipo', code.type)}${tag('CodiceValore', code.value)}</CodiceArticolo>`).join('')}${tag('Descrizione', line.description ?? `Riga ${String(index + 1)}`)}${tag('Quantita', line.quantity === undefined ? '1.00' : line.quantity)}${tag('UnitaMisura', line.unit)}${tag('PrezzoUnitario', line.unitPrice ?? line.total ?? '1.00')}${tag('PrezzoTotale', line.total ?? '1.00')}${tag('AliquotaIVA', line.rate ?? '22.00')}${tag('Natura', line.nature)}</DettaglioLinee>`,
      )
      .join('');
    const taxable = lines.reduce((sum, line) => sum + Number(line.total ?? '1.00'), 0);
    const summary = options.summary === undefined || options.summary === 'auto' ? [{ rate: '22.00', taxable: money(taxable), tax: money((taxable * 22) / 100), exigibility: 'I' }] : (options.summary ?? []);
    const rows2 = (options.summary === null ? [] : summary).map((row) => `<DatiRiepilogo>${tag('AliquotaIVA', row.rate)}${tag('Natura', row.nature)}${tag('ImponibileImporto', row.taxable)}${tag('Imposta', row.tax)}${tag('EsigibilitaIVA', row.exigibility)}${tag('RiferimentoNormativo', row.reference)}</DatiRiepilogo>`).join('');
    const gross = Number(summary[0]?.taxable ?? money(taxable)) + Number(summary[0]?.tax ?? '0');
    const adjustment = options.adjustment === undefined ? '' : `<ScontoMaggiorazione>${tag('Tipo', options.adjustment.type)}${tag('Percentuale', options.adjustment.percentage)}${tag('Importo', options.adjustment.amount)}</ScontoMaggiorazione>`;
    const general = `<DatiGenerali><DatiGeneraliDocumento>${tag('TipoDocumento', options.type === undefined ? 'TD01' : options.type)}${tag('Divisa', options.currency === undefined ? 'EUR' : options.currency)}${tag('Data', options.date === undefined ? '2026-11-20' : options.date)}${tag('Numero', options.number === undefined ? 'FT/2026/001' : options.number)}${adjustment}${tag('ImportoTotaleDocumento', options.total === undefined ? money(gross) : options.total)}${(options.causes ?? []).map((cause) => tag('Causale', cause)).join('')}</DatiGeneraliDocumento></DatiGenerali>`;
    const payments =
      options.payments === null
        ? ''
        : `<DatiPagamento><CondizioniPagamento>TP02</CondizioniPagamento>${(options.payments ?? [{ method: 'MP05', due: '2026-12-20', amount: money(gross), iban: 'IT60X0542811101000000123456' }]).map((payment) => `<DettaglioPagamento>${tag('Beneficiario', payment.beneficiary)}${tag('ModalitaPagamento', payment.method)}${tag('DataScadenzaPagamento', payment.due)}${tag('ImportoPagamento', payment.amount)}${tag('IBAN', payment.iban)}</DettaglioPagamento>`).join('')}</DatiPagamento>`;
    return `<FatturaElettronicaBody>${general}<DatiBeniServizi>${rows}${rows2}</DatiBeniServizi>${payments}</FatturaElettronicaBody>`;
  };
  const header = `<FatturaElettronicaHeader><DatiTrasmissione><IdTrasmittente><IdPaese>IT</IdPaese><IdCodice>04567890123</IdCodice></IdTrasmittente><ProgressivoInvio>00001</ProgressivoInvio><FormatoTrasmissione>FPR12</FormatoTrasmissione><CodiceDestinatario>0000000</CodiceDestinatario></DatiTrasmissione>${party(options.supplier ?? SUPPLIER, 'CedentePrestatore')}${party(options.customer ?? CUSTOMER, 'CessionarioCommittente')}</FatturaElettronicaHeader>`;
  const root = options.root ?? 'p:FatturaElettronica';
  const version = options.format === null ? '' : ` versione="${options.format ?? 'FPR12'}"`;
  const bodies = Array.from({ length: options.bodies ?? 1 }, body).join('');
  return `${options.declaration ?? '<?xml version="1.0" encoding="UTF-8"?>'}<${root}${version} xmlns:p="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2">${header}${bodies}</${root}>`;
}

/** The invoice as the bytes of the file. */
export const invoiceFile = (options: InvoiceOptions = {}): Buffer => Buffer.from(invoiceXml(options), 'utf8');
