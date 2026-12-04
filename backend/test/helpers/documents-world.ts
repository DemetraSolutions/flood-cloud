import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { fixtureId } from './legacy-fixtures.ts';
import { invoiceDocument } from './documents.ts';
import type { TestDatabases } from './mongo.ts';
import type { StoreWorld } from './store-keys.ts';

/** The id of the n-th test document. */
export const did = (n: number): ObjectId => ObjectId.createFromHexString(`0d${n.toString(16).padStart(22, '0')}`);

export const contactA = fixtureId('user', 900);
export const [c1, c2] = [fixtureId('company', 1), fixtureId('company', 2)];
export const [p1, p2, p3] = [fixtureId('place', 1), fixtureId('place', 2), fixtureId('place', 3)];
export const categoryId = new ObjectId();
export const unknownOperator = new ObjectId();
export const unknownCategory = new ObjectId();

/** The date `2026-11-<day>` at the given time, UTC. */
export const day = (text: string): Date => new Date(`2026-11-${text}Z`);

/** The blocks of the stored XML the detail reads: payment, transport, order of purchase and split payment. */
function invoiceXml(): Document {
  return {
    FatturaElettronicaBody: {
      DatiGenerali: {
        DatiTrasporto: {
          DatiAnagraficiVettore: { IdFiscaleIVA: { IdPaese: 'IT', IdCodice: '01111111111' }, Anagrafica: { Denominazione: 'Corriere Veloce S.r.l.' } },
          MezzoTrasporto: 'Furgone',
          CausaleTrasporto: 'Vendita',
          NumeroColli: 2,
          Descrizione: 'Scatole',
          UnitaMisuraPeso: 'KG',
          PesoLordo: 12.5,
          PesoNetto: 11,
          DataInizioTrasporto: '2026-11-26',
          TipoResa: 'EXW',
          IndirizzoResa: { Indirizzo: 'Via Napoli', NumeroCivico: '3', CAP: '80100', Comune: 'Napoli', Provincia: 'NA', Nazione: 'IT' },
          DataOraConsegna: '2026-11-27T15:30:00.000Z',
        },
        DatiOrdineAcquisto: { IdDocumento: 'ORD-1', Data: '2026-11-02', CodiceCUP: 'CUP1', CodiceCIG: 'ZA12345678' },
      },
      DatiPagamento: { CondizioniPagamento: 'TP02', DettaglioPagamento: [{ Beneficiario: 'Bar Esempio S.r.l.', ModalitaPagamento: 'MP05', DataScadenzaPagamento: '2026-12-27', ImportoPagamento: 3, IBAN: 'IT60X0542811101000000123456' }] },
      DatiBeniServizi: { DatiRiepilogo: { EsigibilitaIVA: 'S' } },
    },
  };
}

/** A document of the group: an invoice by default, with the parts every type has. */
export function documentOf(n: number, values: Readonly<Record<string, unknown>> = {}): Document {
  return invoiceDocument({ _id: did(n), companyId: c1, placeId: p1, 'counterpart._id': contactA, ...values });
}

/** The documents of the first group, every kind the tests read. */
export function groupDocuments(operator: ObjectId): Document[] {
  const plain = (n: number, type: string, values: Record<string, unknown> = {}): Document => documentOf(n, { type, fattura_elettronica: undefined, sendStatus: undefined, ...values });
  return [
    documentOf(1, { 'records.0.categories': [categoryId], hubId: 'HUB-SECRET', internalSecret: 'internal-secret', note: 'Nota <b>libera</b>', XML: invoiceXml(), userId: operator, date: day('27T10:15:00.000'), toDocumentId: did(3), totalTaxable: 2.54, totalTax: 0.46, total: 3 }),
    documentOf(2, {
      number: '7',
      prefixSuffix: 'A',
      'company.invoicesPS': 'prefix',
      date: day('26T09:00:00.000'),
      companyId: c2.toHexString(),
      placeId: p2.toHexString(),
      userId: unknownOperator,
      sendStatus: 'rejected',
      total: 100,
      customerType: 2,
      counterpart: { _id: contactA.toHexString(), companyName: 'Acme Srl', companyCode: 'IT01879020517' },
    }),
    documentOf(3, { type: 'credit-note', number: 5, 'fattura_elettronica.tipo': 'TD04', fromDocumentId: did(1), date: day('28T08:00:00.000'), userId: operator, sendStatus: 'delivered', total: -3, totalTaxable: -2.54, totalTax: -0.46 }),
    documentOf(4, { number: 43, date: day('27T10:15:00.000'), placeId: p3, 'fattura_elettronica.tipo': 'TD24', total: 50, prefixSuffix: 'B' }),
    documentOf(5, { number: 44, date: day('20T10:00:00.000'), 'company.code': undefined, sendStatus: 'notQueued' }),
    documentOf(6, { number: 45, date: day('19T10:00:00.000'), 'counterpart.code': 'XXXXXXXXXXXXXXXX', sendStatus: 'sent', total: 7.5 }),
    documentOf(7, { number: 46, date: undefined }),
    documentOf(8, { number: 47, date: '2026-11-18' }),
    plain(9, 'delivery', { number: 1, date: day('25T10:00:00.000'), status: 'invoiced', total: 20 }),
    plain(10, 'delivery', {
      number: 2,
      date: day('24T10:00:00.000'),
      total: 21,
      counterpart: { companyName: '=HYPERLINK("http://example.test")' },
      records: [
        { name: '@evil', qt: 1.5, price: { taxed: 3, discount: 10 }, categories: [categoryId, 'junk', unknownCategory.toHexString()] },
        { name: { it: '-2+3' }, qt: 2, price: { taxed: 1 } },
        'junk',
        { name: { en: 'Only english' }, qt: 1, price: { taxed: 2 } },
      ],
    }),
    plain(11, 'delivery', { number: 3, date: day('24T09:00:00.000'), status: 'draft', total: 22 }),
    plain(12, 'estimate', { number: 1, date: day('23T10:00:00.000'), counterpart: { companyName: 'Preventivi Srl' }, total: 5 }),
    plain(13, 'customer-order', { number: 1, date: day('22T10:00:00.000'), status: 3 }),
    plain(14, 'customer-order', { number: 2, date: day('21T10:00:00.000'), status: '5' }),
    plain(15, 'customer-order', { number: 3, date: day('20T10:00:00.000'), status: 12 }),
    plain(16, 'order', { number: 1, date: day('19T10:00:00.000'), downloaded: true, movementCreated: true }),
    plain(17, 'order', { number: 2, date: day('18T10:00:00.000') }),
    plain(18, 'receipt', { number: 1, date: day('27T10:00:00.000') }),
  ];
}

/** A queue record as the legacy writes it: the document and the group it is of. */
export function queued(n: number, groupId: ObjectId, extra: Document = {}): Document {
  return { _id: did(n), groupId, dealerId: null, type: 'invoice', number: n, date: day('27T10:15:00.000'), sendStatus: 'queued', XML: '<xml>SECRET-XML</xml>', hubId: 'HUB-SECRET', ...extra };
}

/** Inserts the names of the places and the categories of the first group (the places in the copies, the categories in the group database). */
export async function insertNames(ctx: TestDatabases, world: StoreWorld, groupIndex = 0): Promise<void> {
  const groupId = world.group(groupIndex).groupId;
  for (const [_id, name] of [[p1, 'Bar Centro'], [p2, 'Bar; Due'], [p3, '']] as const) {
    await ctx.databases.common().collection('places').updateOne({ _id }, { $set: { groupId, name } }, { upsert: true });
  }
  await ctx.databases.group(groupId, 'cluster0').collection('products_categories').insertOne({ _id: categoryId, name: { it: 'Bevande', en: 'Drinks' } });
}
